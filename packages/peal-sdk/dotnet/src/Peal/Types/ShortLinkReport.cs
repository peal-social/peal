using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One short link, with its clicks each day of the period.
/// </summary>
[Serializable]
public record ShortLinkReport : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The link's clicks each day of the period, oldest first.
    /// </summary>
    [JsonPropertyName("days")]
    public IEnumerable<ShortLinkDay> Days { get; set; } = new List<ShortLinkDay>();

    /// <summary>
    /// The short link.
    /// </summary>
    [JsonPropertyName("link")]
    public required ShortLink Link { get; set; }

    /// <summary>
    /// The days the clicks were counted over.
    /// </summary>
    [JsonPropertyName("period")]
    public required ShortLinkPeriod Period { get; set; }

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
