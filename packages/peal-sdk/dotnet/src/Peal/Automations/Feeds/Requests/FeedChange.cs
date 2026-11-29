using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record FeedChange
{
    /// <summary>
    /// The feed's id, as `automations.feeds.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string FeedId { get; set; }

    /// <summary>
    /// Whether each item's picture is imported into the media library and attached to its post.
    /// </summary>
    [JsonPropertyName("attachPicture")]
    public bool? AttachPicture { get; set; }

    /// <summary>
    /// The ids of the channels its posts are for, in place of those it had.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string>? ChannelIds { get; set; }

    /// <summary>
    /// The id of a channel set whose channels its posts are for too, or null for none.
    /// </summary>
    [JsonPropertyName("channelSetId")]
    public string? ChannelSetId { get; set; }

    /// <summary>
    /// Whether its items become drafts or posts on a queue.
    /// </summary>
    [JsonPropertyName("mode")]
    public FeedMode? Mode { get; set; }

    /// <summary>
    /// The id of the queue its posts go on, or null for the workspace's default queue.
    /// </summary>
    [JsonPropertyName("queueId")]
    public string? QueueId { get; set; }

    /// <summary>
    /// `paused` pauses the feed. `active` sets a paused or stopped feed going again: Peal reads it at once, and the items it holds then never become posts.
    /// </summary>
    [JsonPropertyName("status")]
    public FeedChangeStatus? Status { get; set; }

    /// <summary>
    /// What the feed's posts say: 1000 characters at most and not blank, where `{title}`, `{link}` and `{summary}` are replaced by the item's (a summary gives 280 characters at most). Filled to the longest an item may give, it must still fit a post. By default the title, a blank line and the link.
    /// </summary>
    [JsonPropertyName("template")]
    public string? Template { get; set; }

    /// <summary>
    /// The feed's address: a public HTTPS address, 2048 characters at most. Peal reads a new address at once, and the items it holds then never become posts.
    /// </summary>
    [JsonPropertyName("url")]
    public string? Url { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
