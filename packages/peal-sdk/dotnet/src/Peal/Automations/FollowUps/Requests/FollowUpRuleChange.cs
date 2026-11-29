using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record FollowUpRuleChange
{
    /// <summary>
    /// The follow-up rule's id, as `automations.followUps.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string RuleId { get; set; }

    /// <summary>
    /// The comment it publishes under the post, as the account's own reply: 10000 characters at most, and no longer than each channel's platform takes. Null takes the comment away.
    /// </summary>
    [JsonPropertyName("comment")]
    public string? Comment { get; set; }

    /// <summary>
    /// How many likes a post must have, as analytics last counted them, before the rule acts on it: from 1 to 1,000,000.
    /// </summary>
    [JsonPropertyName("likes")]
    public int? Likes { get; set; }

    /// <summary>
    /// True pauses the rule; false sets a paused rule going again.
    /// </summary>
    [JsonPropertyName("paused")]
    public bool? Paused { get; set; }

    /// <summary>
    /// Whether it reposts the post.
    /// </summary>
    [JsonPropertyName("repost")]
    public bool? Repost { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
