using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record NewPost
{
    /// <summary>
    /// How many seconds to wait for the outcome before answering, from 0 to 60. Left out, it answers at once.
    /// </summary>
    [JsonIgnore]
    public string? Wait { get; set; }

    /// <summary>
    /// Any text of your choosing, 1 to 255 characters, such as a UUID, that makes the request safe to send again: within 24 hours, the same key with the same body answers what the first request made.
    /// </summary>
    [JsonIgnore]
    public string? IdempotencyKey { get; set; }

    /// <summary>
    /// True to let the same content go to a channel that already has it from another post less than 23 hours from its time. Left out or false, that is refused (DuplicatePost).
    /// </summary>
    [JsonPropertyName("allowDuplicate")]
    public bool? AllowDuplicate { get; set; }

    /// <summary>
    /// The ids of the channels it goes to, as `channels.list` answers them. One at least, unless `channelSets` names some, or `when` adds it to a queue, whose channels it then goes to.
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
    /// True to send its links shortened, where the server has short links (`links.status`): each link written with http:// or https:// and longer than a short address goes out as one, per channel. The text kept stays as written; Pinterest, Instagram and TikTok get links as written, as does a link to a channel's own platform, and an edit of a live post sends the text as written. False sends them as written. Left out, the post takes the workspace's default (`byDefault`) when it is made, and keeps it.
    /// </summary>
    [JsonPropertyName("shortenLinks")]
    public bool? ShortenLinks { get; set; }

    /// <summary>
    /// The id of a signature of the workspace to put under its text on every channel, as `posts.signatures.list` answers it.
    /// </summary>
    [JsonPropertyName("signatureId")]
    public string? SignatureId { get; set; }

    /// <summary>
    /// The ids of the workspace's tags to file it under, 10 at most, each once. Left out, none.
    /// </summary>
    [JsonPropertyName("tagIds")]
    public IEnumerable<string>? TagIds { get; set; }

    /// <summary>
    /// When it goes out.
    /// </summary>
    [JsonPropertyName("when")]
    public required PostTiming When { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
