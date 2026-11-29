using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A post on one of its channels, as the channel will receive it.
/// </summary>
[Serializable]
public record ReviewedChannel : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The channel's id.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The parts that follow the post on the channel, in order, as the channel will receive them. An approval covers them. Empty for a post of one part.
    /// </summary>
    [JsonPropertyName("followUps")]
    public IEnumerable<ReviewedPart> FollowUps { get; set; } = new List<ReviewedPart>();

    /// <summary>
    /// The account's name on its platform. Null once the channel was disconnected.
    /// </summary>
    [JsonPropertyName("handle")]
    public string? Handle { get; set; }

    /// <summary>
    /// The files the post shows on this channel in place of its own `media`, in order. An approval covers them. Left out where the channel shows the post's files.
    /// </summary>
    [JsonPropertyName("media")]
    public IEnumerable<ReviewedMedia>? Media { get; set; }

    /// <summary>
    /// What the post has on this channel that only its platform takes, such as a Pin's link and board, or a video's title and privacy. An approval covers them. Null where the platform takes none.
    /// </summary>
    [JsonPropertyName("options")]
    public TargetOptions? Options { get; set; }

    /// <summary>
    /// The channel's platform. Null once the channel was disconnected.
    /// </summary>
    [JsonPropertyName("platform")]
    public Platform? Platform { get; set; }

    /// <summary>
    /// The post's text on this channel, as it will go out.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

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
