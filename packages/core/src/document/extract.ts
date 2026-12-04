export * as DocumentExtract from "./extract.js"

// @ts-ignore Bun embeds the WASM asset when compiling the CLI.
import anydocWasm from "@firecrawl/anydoc-wasm/anydoc_wasm_bg.wasm" with { type: "file" }
import type { FieldsData } from "@kenjiuno/msgreader"
import { isOutlookMessage, isTextDocument } from "@opencode/util/document"
import { FSUtil } from "@opencode/util/fs-util"
import path from "node:path"
import { Mime } from "../mime.js"
import { extractPdfText } from "./pdf.js"

export interface ExtractedDocument {
  text: string
  pages: readonly { page: number; text: string }[]
}

let anydocPromise: Promise<typeof import("@firecrawl/anydoc-wasm")> | undefined

function loadAnydoc() {
  anydocPromise ??= (async () => {
    const anydoc = await import("@firecrawl/anydoc-wasm")
    anydoc.initSync({ module: new Uint8Array(await Bun.file(anydocWasm).arrayBuffer()) })
    return anydoc
  })()
  return anydocPromise
}

export async function extractDocument(bytes: Uint8Array, filename: string): Promise<ExtractedDocument> {
  if (/\.pdf$/i.test(filename)) {
    const pdf = await extractPdfText(bytes)
    return { text: pdf.pages.map((page) => page.text).join("\n\n"), pages: pdf.pages }
  }

  if (isOutlookMessage(filename)) {
    return { text: await extractOutlookMessage(bytes), pages: [] }
  }

  const { toMarkdownBytes } = await loadAnydoc()
  return { text: toMarkdownBytes(bytes), pages: [] }
}

async function openOutlookMessage(bytes: Uint8Array) {
  type Reader = typeof import("@kenjiuno/msgreader").default
  const loaded: { default: Reader | { default: Reader } } = await import("@kenjiuno/msgreader")
  // The standalone Bun executable retains the CommonJS namespace around the default export.
  const MsgReader = typeof loaded.default === "function" ? loaded.default : loaded.default.default
  const reader = new MsgReader(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  const message = reader.getFileData()
  if (message.error || message.dataType !== "msg") throw new Error("Unable to read the Outlook message")
  if (message.messageClass && !/^IPM\.Note(?:\.|$)/i.test(message.messageClass))
    throw new Error("This Outlook .msg file is not an email message")

  return { reader, message }
}

export async function extractOutlookAttachments(bytes: Uint8Array) {
  const { reader, message } = await openOutlookMessage(bytes)
  const files = (message.attachments ?? []).filter((item) => !item.attachmentHidden)
  let remaining = bytes.byteLength
  const attachments = files.slice(0, 32).flatMap((item) => {
    if (item.innerMsgContent || item.dataId === undefined || !item.contentLength || item.contentLength > remaining)
      return []
    const filename = path.win32.basename(item.fileName || item.fileNameShort || item.name || "")
    if (!filename || isOutlookMessage(filename)) return []
    const expected = FSUtil.mimeType(filename)
    const office = isTextDocument(filename)
    if (!office && expected !== "application/pdf" && !expected.startsWith("image/")) return []

    // A corrupt attachment should not prevent the other files from being extracted.
    try {
      const { content } = reader.getAttachment(item)
      if (!content.byteLength || content.byteLength > remaining) return []
      const mime = Mime.detectMedia(content)
      if (mime !== "application/pdf" && !mime?.startsWith("image/") && !office) return []
      remaining -= content.byteLength
      return [{ filename, mime: mime ?? expected, content }]
    } catch {
      return []
    }
  })
  return { attachments, skipped: files.length - attachments.length }
}

async function extractOutlookMessage(bytes: Uint8Array) {
  const { message } = await openOutlookMessage(bytes)
  const address = (name?: string, email?: string) =>
    name && email && name !== email ? `${name} <${email}>` : name || email
  const recipients = message.recipients ?? []
  const attachments = (message.attachments ?? [])
    .filter((item) => !item.attachmentHidden)
    .map((item) => item.fileName || item.fileNameShort || item.name)
    .filter(Boolean)

  const fields = [
    ["Subject", message.subject],
    ["From", address(message.senderName, message.senderSmtpAddress || message.senderEmail)],
    ...(["to", "cc", "bcc"] as const).map((type) => [
      { to: "To", cc: "Cc", bcc: "Bcc" }[type],
      recipients
        .filter((item) => (item.recipType ?? "to") === type)
        .map((item) => address(item.name, item.smtpAddress || item.email))
        .filter(Boolean)
        .join(", "),
    ]),
    ["Date", message.clientSubmitTime || message.messageDeliveryTime],
    ["Attachments (filenames)", attachments.join(", ")],
  ].flatMap(([label, value]) => (value ? [`${label}: ${value.trim()}`] : []))

  const body = await outlookBody(message)
  return [fields.join("\n"), body || "(Empty message body)"].filter(Boolean).join("\n\n")
}

async function outlookBody(message: FieldsData) {
  if (message.body?.trim()) return message.body.trim()

  const html =
    message.bodyHtml?.trim() ||
    (message.html?.length
      ? new TextDecoder(message.internetCodepage === 1252 ? "windows-1252" : "utf-8").decode(message.html)
      : "")
  if (html) {
    const { convertHTMLToMarkdown } = await import("../tool/html-markdown.js")
    const text = convertHTMLToMarkdown(html).trim()
    if (text) return text
  }

  const rtf = message.compressedRtf
  if (!rtf?.length) return ""
  // The RTF decoder reads the compressed size from the message and expands into a JS array.
  const header = new DataView(rtf.buffer, rtf.byteOffset, rtf.byteLength)
  if (rtf.byteLength < 16 || header.getUint32(0, true) < 12 || header.getUint32(0, true) > rtf.byteLength - 4)
    throw new Error("Invalid Outlook message RTF body")
  if (rtf.byteLength > 1024 * 1024 || header.getUint32(4, true) > 5 * 1024 * 1024)
    throw new Error("Outlook message RTF body exceeds the extraction limit")
  const { decompressRTF } = await import("@kenjiuno/decompressrtf")
  const { toMarkdownBytes } = await loadAnydoc()
  return toMarkdownBytes(Uint8Array.from(decompressRTF(Array.from(rtf))), "rtf").trim()
}
