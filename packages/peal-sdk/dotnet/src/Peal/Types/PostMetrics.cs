using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A post's counts on its platform. A count the platform does not tell is null: unknown, never zero.
/// </summary>
[Serializable]
public record PostMetrics : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Clicks on the post; null where the platform does not tell it, which is not zero.
    /// </summary>
    [JsonPropertyName("clicks")]
    public int? Clicks { get; set; }

    /// <summary>
    /// How many times the post was shown. Neither Mastodon nor Bluesky tells it; null where the platform does not tell it, which is not zero.
    /// </summary>
    [JsonPropertyName("impressions")]
    public int? Impressions { get; set; }

    /// <summary>
    /// Likes: Mastodon's favourites, Pinterest's reactions.
    /// </summary>
    [JsonPropertyName("likes")]
    public required int Likes { get; set; }

    /// <summary>
    /// How many posts quote the post. Mastodon counts them from version 4.5; null where the platform does not tell it, which is not zero.
    /// </summary>
    [JsonPropertyName("quotes")]
    public int? Quotes { get; set; }

    /// <summary>
    /// How many accounts saw the post; null where the platform does not tell it, which is not zero.
    /// </summary>
    [JsonPropertyName("reach")]
    public int? Reach { get; set; }

    /// <summary>
    /// Replies to the post.
    /// </summary>
    [JsonPropertyName("replies")]
    public required int Replies { get; set; }

    /// <summary>
    /// Reposts: Mastodon's boosts, Pinterest's saves.
    /// </summary>
    [JsonPropertyName("reposts")]
    public required int Reposts { get; set; }

    /// <summary>
    /// Saves (bookmarks); null where the platform does not tell it, which is not zero.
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
