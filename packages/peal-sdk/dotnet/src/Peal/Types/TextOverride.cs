using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a part of a post has on one of its channels instead of its own: its text there and, when `media` is given, the files it shows there. Each channel is checked on the media it receives.
/// </summary>
[Serializable]
public record TextOverride : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The channel's id, as `channels.list` answers it. The post must go to it.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The images and videos the part shows on this channel instead of its own, in order, 20 at most, each file once. An empty list shows none there. Left out, the channel shows the part's own media, and Peal answers it only on an override that gives some.
    /// </summary>
    [JsonPropertyName("media")]
    public IEnumerable<MediaAttachment>? Media { get; set; }

    /// <summary>
    /// The text the part has on this channel, 65536 characters at most, never empty. To give a channel media alone, send the post's text here: it then stays the channel's text when the post's text changes.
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
