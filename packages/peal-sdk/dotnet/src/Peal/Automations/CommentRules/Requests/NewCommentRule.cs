using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record NewCommentRule
{
    /// <summary>
    /// The id of the channel whose posts' comments the rule answers. Give exactly one of `channelId` and `postId`.
    /// </summary>
    [JsonPropertyName("channelId")]
    public string? ChannelId { get; set; }

    /// <summary>
    /// The words the rule listens for: 1 to 10, each 60 characters at most. A comment matches when it holds one as a whole word, whatever its case and accents.
    /// </summary>
    [JsonPropertyName("keywords")]
    public IEnumerable<string> Keywords { get; set; } = new List<string>();

    /// <summary>
    /// The id of a post that went out, whose comments the rule answers on the channels the post is for. Give exactly one of `channelId` and `postId`.
    /// </summary>
    [JsonPropertyName("postId")]
    public string? PostId { get; set; }

    /// <summary>
    /// The one private message sent to the author of each comment the rule answers, after its public reply is out: on Instagram and Facebook Pages, within 7 days of the comment, on the channels whose messages are on. Plain text, 5000 characters at most, not empty. Left out, the rule answers in public only.
    /// </summary>
    [JsonPropertyName("privateReply")]
    public string? PrivateReply { get; set; }

    /// <summary>
    /// The public reply the rule sends. Plain text, 5000 characters at most, not empty, and no longer than each platform takes.
    /// </summary>
    [JsonPropertyName("reply")]
    public required string Reply { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
