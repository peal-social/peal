using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record DeleteCommentRulesRequest
{
    /// <summary>
    /// The id of the comment rule.
    /// </summary>
    [JsonIgnore]
    public required string RuleId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
