using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A published post's organic counts and paid numbers side by side, never summed: paid numbers are part of what a platform counts on the post.
/// </summary>
[Serializable]
public record PostAdPerformance : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The post's boosts made through Peal.
    /// </summary>
    [JsonPropertyName("boosts")]
    public IEnumerable<Boost> Boosts { get; set; } = new List<Boost>();

    /// <summary>
    /// The post's organic counts, one entry per channel it went out on. Empty for someone who may not read analytics.
    /// </summary>
    [JsonPropertyName("organic")]
    public IEnumerable<OrganicCounts> Organic { get; set; } = new List<OrganicCounts>();

    /// <summary>
    /// What the ads that promote the post did, one entry per ad account, as amounts of different currencies never add.
    /// </summary>
    [JsonPropertyName("paid")]
    public IEnumerable<PostAdPerformancePaidItem> Paid { get; set; } =
        new List<PostAdPerformancePaidItem>();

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
