using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ArticleStatePublished : IJsonOnDeserialized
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
    /// When Peal last sent it to the site again, in UTC (ISO 8601), or null.
    /// </summary>
    [JsonPropertyName("editedAt")]
    public DateTime? EditedAt { get; set; }

    /// <summary>
    /// The post's address on the site, or null when the site gave none.
    /// </summary>
    [JsonPropertyName("permalink")]
    public string? Permalink { get; set; }

    /// <summary>
    /// The post's id on the site.
    /// </summary>
    [JsonPropertyName("platformPostId")]
    public required string PlatformPostId { get; set; }

    /// <summary>
    /// When it was published, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("publishedAt")]
    public required DateTime PublishedAt { get; set; }

    /// <summary>
    /// When Peal moved it to the site's trash, in UTC (ISO 8601), or null.
    /// </summary>
    [JsonPropertyName("removedAt")]
    public DateTime? RemovedAt { get; set; }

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
