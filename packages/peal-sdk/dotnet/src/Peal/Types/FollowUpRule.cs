using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A rule that follows the workspace's own posts up once they have enough likes: a comment under the post, a repost of it, or both, once each.
/// </summary>
[Serializable]
public record FollowUpRule : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether what the rule sends was approved.
    /// </summary>
    [JsonPropertyName("approval")]
    public required FollowUpApprovalState Approval { get; set; }

    /// <summary>
    /// When it was approved, in UTC (ISO 8601); null unless approved.
    /// </summary>
    [JsonPropertyName("approvedAt")]
    public DateTime? ApprovedAt { get; set; }

    /// <summary>
    /// The id of the member who approved it; null unless approved, and once their account closed.
    /// </summary>
    [JsonPropertyName("approvedBy")]
    public string? ApprovedBy { get; set; }

    /// <summary>
    /// What each channel it acts on can carry, kind by kind: its post's channels, or its channel.
    /// </summary>
    [JsonPropertyName("channels")]
    public IEnumerable<ChannelFollowUps> Channels { get; set; } = new List<ChannelFollowUps>();

    /// <summary>
    /// The id of the channel whose posts it acts on; null for a post's rule.
    /// </summary>
    [JsonPropertyName("channelId")]
    public string? ChannelId { get; set; }

    /// <summary>
    /// The comment it publishes under the post; null for none.
    /// </summary>
    [JsonPropertyName("comment")]
    public string? Comment { get; set; }

    /// <summary>
    /// When the rule was started, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// Why it ended; null unless it did.
    /// </summary>
    [JsonPropertyName("endedReason")]
    public FollowUpEndReason? EndedReason { get; set; }

    /// <summary>
    /// What it armed, newest first: its latest 20.
    /// </summary>
    [JsonPropertyName("followUps")]
    public IEnumerable<FollowUp> FollowUps { get; set; } = new List<FollowUp>();

    /// <summary>
    /// The rule's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// How many likes a post must have before the rule acts on it.
    /// </summary>
    [JsonPropertyName("likes")]
    public required int Likes { get; set; }

    /// <summary>
    /// The id of the post it acts on; null for a channel's rule.
    /// </summary>
    [JsonPropertyName("postId")]
    public string? PostId { get; set; }

    /// <summary>
    /// Whether it reposts the post.
    /// </summary>
    [JsonPropertyName("repost")]
    public required bool Repost { get; set; }

    /// <summary>
    /// The id of the member who started it; null for an API key, or once they left Peal.
    /// </summary>
    [JsonPropertyName("startedBy")]
    public string? StartedBy { get; set; }

    /// <summary>
    /// How it was started: in the web app, with an API key or through an application. It acts as that.
    /// </summary>
    [JsonPropertyName("startedVia")]
    public required PostOrigin StartedVia { get; set; }

    /// <summary>
    /// Whether the rule acts, or why not.
    /// </summary>
    [JsonPropertyName("status")]
    public required FollowUpRuleStatus Status { get; set; }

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
