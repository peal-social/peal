using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The latest counts of a range's posts, added up. Quotes, impressions, clicks, reach and saves are null when no post had any: unknown, never zero. Engagement is likes, reposts, replies and quotes together.
/// </summary>
[Serializable]
public record DashboardTotals : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The posts' clicks, added up; null when no post had any.
    /// </summary>
    [JsonPropertyName("clicks")]
    public int? Clicks { get; set; }

    /// <summary>
    /// Likes, reposts, replies and quotes together.
    /// </summary>
    [JsonPropertyName("engagement")]
    public required int Engagement { get; set; }

    /// <summary>
    /// The posts' impressions, added up; null when no post had any.
    /// </summary>
    [JsonPropertyName("impressions")]
    public int? Impressions { get; set; }

    /// <summary>
    /// The posts' likes, added up.
    /// </summary>
    [JsonPropertyName("likes")]
    public required int Likes { get; set; }

    /// <summary>
    /// How many posts went live, counting each channel a post went out on.
    /// </summary>
    [JsonPropertyName("posts")]
    public required int Posts { get; set; }

    /// <summary>
    /// The posts' quotes, added up; null when no post had any.
    /// </summary>
    [JsonPropertyName("quotes")]
    public int? Quotes { get; set; }

    /// <summary>
    /// The posts' reach, added up; null when no post had any.
    /// </summary>
    [JsonPropertyName("reach")]
    public int? Reach { get; set; }

    /// <summary>
    /// The posts' replies, added up.
    /// </summary>
    [JsonPropertyName("replies")]
    public required int Replies { get; set; }

    /// <summary>
    /// The posts' reposts, added up.
    /// </summary>
    [JsonPropertyName("reposts")]
    public required int Reposts { get; set; }

    /// <summary>
    /// The posts' saves, added up; null when no post had any.
    /// </summary>
    [JsonPropertyName("saves")]
    public int? Saves { get; set; }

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
