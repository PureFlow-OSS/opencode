using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Caching.Memory;

static class PublicLandingPage
{
  public static async Task DownloadAsync(HttpContext context, ExternalDeliveryOptions settings,
    IHttpClientFactory clients, IMemoryCache cache)
  {
    var request = context.Request;
    var origin = request.Headers.Origin.ToString();
    if (origin.Length > 0 && origin != ExternalDelivery.PublicBaseUrl
      || request.Headers["Sec-Fetch-Site"].ToString() == "cross-site")
    {
      context.Response.StatusCode = StatusCodes.Status403Forbidden;
      return;
    }

    const int maxFormBytes = 4096;
    if (request.ContentLength > maxFormBytes || request.ContentType?.Split(';', 2)[0] != "application/x-www-form-urlencoded")
    {
      await ErrorAsync(context, 400, "Ungültige Downloadanfrage.");
      return;
    }
    if (context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
      limit.MaxRequestBodySize = maxFormBytes;

    IFormCollection form;
    try { form = await request.ReadFormAsync(context.RequestAborted); }
    catch (InvalidDataException)
    {
      await ErrorAsync(context, 400, "Ungültige Downloadanfrage.");
      return;
    }

    var key = form["apiKey"].ToString().Trim();
    var audience = form["audience"].ToString();
    UpdaterChannel? channel = null;
    if (key.Length is > 0 and <= 1024 && key.All(character => character is >= '!' and <= '~'))
      channel = audience switch
      {
        "internal" => await context.RequestServices.GetRequiredService<UpdaterRolloutResolver>().ResolvePublicInternalAsync(key, context.RequestAborted),
        "customer" => (await ExternalDelivery.ResolveCustomerAsync(context, key, settings, clients, cache))?.Channel,
        _ => null,
      };

    if (channel is not { } authorized)
    {
      await ErrorAsync(context, 403, "Der Download konnte nicht freigegeben werden. Prüfe deinen API Key und den ausgewählten Zugang.");
      return;
    }
    if (context.RequestServices.GetRequiredService<UpdaterChannelStateStore>().IsStopped(authorized))
    {
      await ErrorAsync(context, 503, "Der Download ist vorübergehend pausiert.");
      return;
    }

    var installer = context.RequestServices.GetRequiredService<LocalFeed>().FindWindowsInstaller(authorized);
    if (installer is null)
    {
      await ErrorAsync(context, 404, "Für deinen Zugang steht derzeit kein Windows-Installer bereit.");
      return;
    }
    await Results.File(installer, "application/octet-stream", fileDownloadName: Path.GetFileName(installer)).ExecuteAsync(context);
  }

  static Task ErrorAsync(HttpContext context, int status, string message) =>
    Results.Content(Html.Replace("<!-- download-status -->", $"<p class=\"error\" role=\"alert\">{System.Net.WebUtility.HtmlEncode(message)}</p>"),
      "text/html; charset=utf-8", statusCode: status).ExecuteAsync(context);

  public const string Html = """
    <!doctype html>
    <html lang="de">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>OpenCode Desktop · AI Factory</title>
      <style>
        :root { color-scheme: light; --blue: #235577; --yellow: #ffd500; }
        * { box-sizing: border-box; }
        body {
          margin: 0;
          background: #f3f6f8;
          color: #233947;
          font: 16px/1.6 "IBM Plex Sans", system-ui, sans-serif;
        }
        header { padding: 18px 0; background: #fff; border-bottom: 4px solid var(--yellow); }
        .container { width: min(100% - 32px, 840px); margin-inline: auto; }
        .brand { color: var(--blue); font-size: 15px; font-weight: 750; }
        main.container { margin-block: clamp(32px, 9vw, 104px); }
        .card {
          padding: clamp(24px, 6vw, 64px);
          background: #fff;
          border: 1px solid #d6e0e7;
          border-radius: 16px;
          box-shadow: 0 12px 40px rgb(29 72 105 / 8%);
        }
        h1 { margin: 0; color: var(--blue); font-size: clamp(32px, 7vw, 56px); line-height: 1.1; }
        .intro { max-width: 52ch; margin: 18px 0 28px; font-size: 18px; }
        form { display: grid; gap: 12px; margin-bottom: 28px; }
        label { display: grid; gap: 4px; font-weight: 650; }
        input, select, button { min-height: 44px; padding: 8px 12px; border-radius: 6px; font: inherit; }
        input, select { width: 100%; background: #fff; color: inherit; border: 1px solid #879eae; }
        button { justify-self: start; color: #fff; background: var(--blue); border: 0; cursor: pointer; font-weight: 650; }
        :focus-visible { outline: 2px solid var(--blue); outline-offset: 3px; }
        .error { margin: 0; color: #982a24; }
        .help { padding: 18px 22px; background: #eaf1f6; border-left: 4px solid var(--yellow); border-radius: 8px; }
        .help h2 { margin: 0 0 4px; color: var(--blue); font-size: 16px; }
        .help p { margin: 0; }
      </style>
    </head>
    <body>
      <header><div class="container brand">AI Factory</div></header>
      <main class="container">
        <section class="card" aria-labelledby="title">
          <h1 id="title">OpenCode Desktop</h1>
          <p class="intro">Über diesen Dienst erhält deine OpenCode-Installation die Updates, die für deine Organisation freigegeben sind.</p>
          <form method="post" action="/download" autocomplete="off">
            <label>Zugang
              <select name="audience" required>
                <option value="">Bitte auswählen</option>
                <option value="internal">Mitarbeitende</option>
                <option value="customer">Kunden</option>
              </select>
            </label>
            <label>API Key
              <input type="password" name="apiKey" autocomplete="off" maxlength="1024" required>
            </label>
            <!-- download-status -->
            <button type="submit">Windows-Installer herunterladen</button>
          </form>
          <div class="help">
            <h2>Updates prüfen</h2>
            <p>Öffne in der Desktop-App die Einstellungen und wähle unter „Präferenzen → Updates“ die Option „Jetzt prüfen“.</p>
          </div>
        </section>
      </main>
    </body>
    </html>
    """;
}
