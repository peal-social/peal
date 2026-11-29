using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record PostImport
{
    /// <summary>
    /// Any text of your choosing, 1 to 255 characters, such as a UUID, that makes the request safe to send again: within 24 hours, the same key with the same body answers what the first request made.
    /// </summary>
    [JsonIgnore]
    public string? IdempotencyKey { get; set; }

    /// <summary>
    /// The CSV file, as text, 1000000 characters at most and 100 rows under its first line, which names the columns.
    /// </summary>
    [JsonPropertyName("csv")]
    public required string Csv { get; set; }

    /// <summary>
    /// True to check the file and make nothing. Left out, false.
    /// </summary>
    [JsonPropertyName("dryRun")]
    public bool? DryRun { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
