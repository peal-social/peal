using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A short address a post went out with on one channel, and how many visits it had over the period. The count is approximate: automated readers are left out by their names, and nothing about the visitors is kept.
/// </summary>
[Serializable]
public record ShortLink : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the channel the post went out on with the link.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The clicks counted over the period asked.
    /// </summary>
    [JsonPropertyName("clicks")]
    public required int Clicks { get; set; }

    /// <summary>
    /// When the short link was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// Where the link leads: the address the post's text held.
    /// </summary>
    [JsonPropertyName("destination")]
    public required string Destination { get; set; }

    /// <summary>
    /// Whether the server's staff turned the link off: it then answers 410.
    /// </summary>
    [JsonPropertyName("disabled")]
    public required bool Disabled { get; set; }

    /// <summary>
    /// The short link's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The part of the post the link is in: 0 for the post itself, then the parts of its thread.
    /// </summary>
    [JsonPropertyName("part")]
    public required int Part { get; set; }

    /// <summary>
    /// The id of the post the link went out with.
    /// </summary>
    [JsonPropertyName("postId")]
    public required string PostId { get; set; }

    /// <summary>
    /// The short address, on this server's base; null once the server has none.
    /// </summary>
    [JsonPropertyName("shortUrl")]
    public string? ShortUrl { get; set; }

    /// <summary>
    /// The id of the post's target on the channel, as the post lists it in `targets`.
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
