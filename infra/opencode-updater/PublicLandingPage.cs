static class PublicLandingPage
{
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
