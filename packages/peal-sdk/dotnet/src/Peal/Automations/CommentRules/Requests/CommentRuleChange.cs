using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record CommentRuleChange
{
    /// <summary>
    /// The id of the comment rule.
    /// </summary>
    [JsonIgnore]
    public required string RuleId { get; set; }

    /// <summary>
    /// The rule's new keywords. The words the rule listens for: 1 to 10, each 60 characters at most. A comment matches when it holds one as a whole word, whatever its case and accents.
    /// </summary>
    [JsonPropertyName("keywords")]
    public IEnumerable<string>? Keywords { get; set; }

    /// <summary>
    /// `true` pauses the rule; `false` sets it going again.
    /// </summary>
    [JsonPropertyName("paused")]
    public bool? Paused { get; set; }

    /// <summary>
    /// The rule's new private reply, 5000 characters at most, not empty. Null takes it off.
    /// </summary>
    [JsonPropertyName("privateReply")]
    public string? PrivateReply { get; set; }

    /// <summary>
    /// The rule's new public reply, 5000 characters at most, not empty.
    /// </summary>
    [JsonPropertyName("reply")]
    public string? Reply { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
