using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record PostToValidate
{
    /// <summary>
    /// True to let the same content go to a channel that already has it from another post less than 23 hours from its time. Left out or false, that is refused (DuplicatePost).
    /// </summary>
    [JsonPropertyName("allowDuplicate")]
    public bool? AllowDuplicate { get; set; }

    /// <summary>
    /// The ids of the channels it goes to, as `channels.list` answers them.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string> ChannelIds { get; set; } = new List<string>();

    /// <summary>
    /// The channel sets it goes to as well, each named by its id or its name, whatever its case: their connected channels, with the options each set keeps for them where the post gives none.
    /// </summary>
    [JsonPropertyName("channelSets")]
    public IEnumerable<string>? ChannelSets { get; set; }

    /// <summary>
    /// What it says.
    /// </summary>
    [JsonPropertyName("content")]
    public required PostContent Content { get; set; }

    /// <summary>
    /// True to put each channel's default signature under its text: the workspace's under the post's text, and a platform's or a channel's own under the text that channel has instead. A signature is never added under a text that already ends with it.
    /// </summary>
    [JsonPropertyName("defaultSignatures")]
    public bool? DefaultSignatures { get; set; }

    /// <summary>
    /// The options it has on some of its channels, whose platform takes them, once per channel. A channel it gives none on takes the channel's default options.
    /// </summary>
    [JsonPropertyName("options")]
    public IEnumerable<ChannelOptions>? Options { get; set; }

    /// <summary>
    /// As `posts.create` takes it. The check counts the text as written, which a short address never makes longer.
    /// </summary>
    [JsonPropertyName("shortenLinks")]
    public bool? ShortenLinks { get; set; }

    /// <summary>
    /// The id of a signature of the workspace to put under its text on every channel, as `posts.signatures.list` answers it.
    /// </summary>
    [JsonPropertyName("signatureId")]
    public string? SignatureId { get; set; }

    /// <summary>
    /// When it would go out. Left out, as for a draft, neither the time nor the plan's room is checked.
    /// </summary>
    [JsonPropertyName("when")]
    public PostTiming? When { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
