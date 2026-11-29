using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One attempt at publishing a post on one of its channels.
/// </summary>
[Serializable]
public record PublicationAttempt : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The attempt's number in its round, from 1.
    /// </summary>
    [JsonPropertyName("attempt")]
    public required int Attempt { get; set; }

    /// <summary>
    /// When the attempt ended, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("finishedAt")]
    public required DateTime FinishedAt { get; set; }

    /// <summary>
    /// The place of the part it sent, from 0 (the first part).
    /// </summary>
    [JsonPropertyName("part")]
    public required int Part { get; set; }

    /// <summary>
    /// The code behind a refusal, for support and for programs that tell refusals apart more finely than `result`: the platform's own error code as it gave it (`duplicate`, `190`, `quotaExceeded`), or Peal's when Peal refused before calling the platform. Null when the attempt was not refused, or the refusal has no code. Codes are the platforms', and change with them.
    /// </summary>
    [JsonPropertyName("refusalCode")]
    public string? RefusalCode { get; set; }

    /// <summary>
    /// How it ended.
    /// </summary>
    [JsonPropertyName("result")]
    public required AttemptResult Result { get; set; }

    /// <summary>
    /// When Peal tried again, in UTC (ISO 8601). Null when it did not.
    /// </summary>
    [JsonPropertyName("retryAt")]
    public DateTime? RetryAt { get; set; }

    /// <summary>
    /// The round it belongs to: 1, and one more for each repost.
    /// </summary>
    [JsonPropertyName("round")]
    public required int Round { get; set; }

    /// <summary>
    /// When the attempt started, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("startedAt")]
    public required DateTime StartedAt { get; set; }

    /// <summary>
    /// The id of the target, the post on one channel, it was for.
    /// </summary>
    [JsonPropertyName("targetId")]
    public required string TargetId { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
