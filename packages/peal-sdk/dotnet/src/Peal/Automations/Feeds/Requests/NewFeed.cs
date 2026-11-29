using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record NewFeed
{
    /// <summary>
    /// Whether each item's picture is imported into the media library and attached to its post. False when left out. Whoever adds the feed needs media:upload.
    /// </summary>
    [JsonPropertyName("attachPicture")]
    public bool? AttachPicture { get; set; }

    /// <summary>
    /// The ids of the channels its posts are for, as `channels.list` answers them. None when left out.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string>? ChannelIds { get; set; }

    /// <summary>
    /// The id of a channel set whose channels its posts are for too.
    /// </summary>
    [JsonPropertyName("channelSetId")]
    public string? ChannelSetId { get; set; }

    /// <summary>
    /// Whether its items become drafts or posts on a queue. `draft` when left out.
    /// </summary>
    [JsonPropertyName("mode")]
    public FeedMode? Mode { get; set; }

    /// <summary>
    /// The id of the queue its posts go on, for `queue`. The workspace's default queue when left out.
    /// </summary>
    [JsonPropertyName("queueId")]
    public string? QueueId { get; set; }

    /// <summary>
    /// What the feed's posts say: 1000 characters at most and not blank, where `{title}`, `{link}` and `{summary}` are replaced by the item's (a summary gives 280 characters at most). Filled to the longest an item may give, it must still fit a post. By default the title, a blank line and the link.
    /// </summary>
    [JsonPropertyName("template")]
    public string? Template { get; set; }

    /// <summary>
    /// The feed's address: a public HTTPS address, 2048 characters at most.
    /// </summary>
    [JsonPropertyName("url")]
    public required string Url { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
