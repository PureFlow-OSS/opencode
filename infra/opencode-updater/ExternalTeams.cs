using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Options;
using System.Net.Http.Headers;
using System.Text.Json;

sealed record ExternalTeam(string Id, string Name, string? Channel, bool Managed);
sealed record ExternalTeamAssignment(string? Channel);

sealed class ExternalTeams(IWebHostEnvironment environment, IOptions<ExternalDeliveryOptions> configured, IHttpClientFactory clients)
{
  public async Task<ExternalTeam[]> ListAsync(CancellationToken cancellationToken)
  {
    var gateway = configured.Value.LiteLLM;
    if (string.IsNullOrWhiteSpace(gateway.ApiKey))
      throw new InvalidOperationException("Set the external LiteLLM catalog key to load teams.");
    using var message = new HttpRequestMessage(HttpMethod.Get, $"{gateway.BaseUrl.TrimEnd('/')}/team/list");
    message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", gateway.ApiKey.Trim());
    message.Headers.TryAddWithoutValidation("x-litellm-api-key", gateway.ApiKey.Trim());
    using var response = await clients.CreateClient("external-litellm").SendAsync(message, cancellationToken);
    response.EnsureSuccessStatusCode();
    using var document = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
    if (document.RootElement.ValueKind != JsonValueKind.Array) throw new JsonException("Invalid LiteLLM team list");
    await using var db = await OpenAsync(cancellationToken);
    var result = new List<ExternalTeam>();
    foreach (var team in document.RootElement.EnumerateArray())
    {
      if (team.ValueKind != JsonValueKind.Object || !team.TryGetProperty("team_id", out var value) || value.ValueKind != JsonValueKind.String
        || value.GetString() is not { Length: > 0 and <= 256 } id) continue;
      var name = team.TryGetProperty("team_alias", out var alias) && alias.ValueKind == JsonValueKind.String ? alias.GetString() : null;
      var saved = await ReadAsync(db, id, cancellationToken);
      var assignment = saved ?? LegacyChannel(id);
      result.Add(new(id, string.IsNullOrWhiteSpace(name) ? id : name, assignment == "disabled" ? null : assignment, saved is not null));
    }
    return result.OrderBy(team => team.Name, StringComparer.OrdinalIgnoreCase).ToArray();
  }

  public async Task<string?> AssignmentAsync(string id, CancellationToken cancellationToken)
  {
    await using var db = await OpenAsync(cancellationToken);
    return await ReadAsync(db, id, cancellationToken);
  }

  public string? LegacyChannel(string id)
  {
    if (id == configured.Value.RaitecTeamId?.Trim()) return "raitec-customer";
    return id == configured.Value.TeamId?.Trim() ? "external" : null;
  }

  public async Task SetAsync(string id, string? channel, CancellationToken cancellationToken)
  {
    await using var db = await OpenAsync(cancellationToken);
    await using var command = db.CreateCommand();
    command.CommandText = """
      INSERT INTO ExternalTeamAssignments (TeamId, Channel) VALUES ($team, $channel)
      ON CONFLICT(TeamId) DO UPDATE SET Channel = excluded.Channel
      """;
    command.Parameters.AddWithValue("$team", id);
    command.Parameters.AddWithValue("$channel", channel ?? "disabled");
    await command.ExecuteNonQueryAsync(cancellationToken);
  }

  static async Task<string?> ReadAsync(SqliteConnection db, string id, CancellationToken cancellationToken)
  {
    await using var command = db.CreateCommand();
    command.CommandText = "SELECT Channel FROM ExternalTeamAssignments WHERE TeamId = $team";
    command.Parameters.AddWithValue("$team", id);
    return await command.ExecuteScalarAsync(cancellationToken) as string;
  }

  async Task<SqliteConnection> OpenAsync(CancellationToken cancellationToken)
  {
    var db = new SqliteConnection($"Data Source={Path.Combine(environment.ContentRootPath, "data", "feedback.db")}");
    await db.OpenAsync(cancellationToken);
    return db;
  }
}
