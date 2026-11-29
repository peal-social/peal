using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ArticleStateFailed : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When Peal sends the article, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("scheduledAt")]
    public required DateTime ScheduledAt { get; set; }

    /// <summary>
    /// The IANA time zone the article is scheduled in.
    /// </summary>
    [JsonPropertyName("timeZone")]
    public required string TimeZone { get; set; }

    /// <summary>
    /// The site's own error code, for support, or null.
    /// </summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>
    /// When it failed, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("failedAt")]
    public required DateTime FailedAt { get; set; }

    /// <summary>
    /// Why it failed.
    /// </summary>
    [JsonPropertyName("reason")]
    public required FailureReason Reason { get; set; }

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
