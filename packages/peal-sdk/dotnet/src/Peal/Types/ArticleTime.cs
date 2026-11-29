using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// When an article goes out: at `at`, or now when it is left out, with the time zone it is scheduled in.
/// </summary>
[Serializable]
public record ArticleTime : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When Peal sends the article, in UTC (ISO 8601); it must not have passed. Left out, now.
    /// </summary>
    [JsonPropertyName("at")]
    public DateTime? At { get; set; }

    /// <summary>
    /// The IANA time zone the article is scheduled in, such as `Europe/Paris` (InvalidTimeZone otherwise).
    /// </summary>
    [JsonPropertyName("timeZone")]
    public required string TimeZone { get; set; }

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
