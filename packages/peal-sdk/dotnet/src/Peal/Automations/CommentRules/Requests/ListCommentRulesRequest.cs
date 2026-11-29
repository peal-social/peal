using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record ListCommentRulesRequest
{
    /// <summary>
    /// The `nextCursor` of the previous page, for the next one. Left out, the first page.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many comment rules to answer, from 1 to 100. 50 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// Lists only the rules in this status.
    /// </summary>
    [JsonIgnore]
    public CommentRuleStatus? Status { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
