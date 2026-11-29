using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record NewFollowUpRule
{
    /// <summary>
    /// The id of the channel whose posts, published from now on, it acts on. Give it or `postId`, not both.
    /// </summary>
    [JsonPropertyName("channelId")]
    public string? ChannelId { get; set; }

    /// <summary>
    /// The comment it publishes under the post, as the account's own reply: 10000 characters at most, and no longer than each channel's platform takes. No comment when left out.
    /// </summary>
    [JsonPropertyName("comment")]
    public string? Comment { get; set; }

    /// <summary>
    /// How many likes a post must have, as analytics last counted them, before the rule acts on it: from 1 to 1,000,000.
    /// </summary>
    [JsonPropertyName("likes")]
    public required int Likes { get; set; }

    /// <summary>
    /// The id of the post it acts on, on each of its channels that can carry it. Give it or `channelId`, not both.
    /// </summary>
    [JsonPropertyName("postId")]
    public string? PostId { get; set; }

    /// <summary>
    /// Whether it reposts the post. False when left out.
    /// </summary>
    [JsonPropertyName("repost")]
    public bool? Repost { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
