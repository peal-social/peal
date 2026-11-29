using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a channel can carry of a comment rule.
/// </summary>
[Serializable]
public record ChannelCommentRule : IJsonOnDeserialized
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
    /// The channel's platform.
    /// </summary>
    [JsonPropertyName("platform")]
    public required Platform Platform { get; set; }

    /// <summary>
    /// Whether the channel can carry the rule's private reply, whether the rule has one or not.
    /// </summary>
    [JsonPropertyName("privateReply")]
    public required CommentRulePrivateAbility PrivateReply { get; set; }

    /// <summary>
    /// Whether the channel can carry the rule's public reply.
    /// </summary>
    [JsonPropertyName("reply")]
    public required CommentRuleAbility Reply { get; set; }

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
