export const outlookMessageMime = "application/vnd.ms-outlook"

export const isOutlookMessage = (filename: string) => /\.msg$/i.test(filename)

export const isTextDocument = (filename: string) =>
  /\.(docx?|docm|xlsx?|xlsm|xlsb|pptx?|pptm|odt|ods|odp|rtf|epub)$/i.test(filename) || isOutlookMessage(filename)
