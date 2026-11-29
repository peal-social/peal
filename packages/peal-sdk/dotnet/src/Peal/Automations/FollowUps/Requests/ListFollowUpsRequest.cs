using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record ListFollowUpsRequest
{
    /// <summary>
    /// Where the page starts: the `nextCursor` of the page before. The first page when left out.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many rules to answer, from 1 to 100. 50 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// Answers only the rules of this post.
    /// </summary>
    [JsonIgnore]
    public string? PostId { get; set; }

    /// <summary>
    /// Where a follow-up rule is. `active`: it acts. `paused`: it sends nothing until it is set going again. `ended`: it acts no more, and `endedReason` says why.
    /// </summary>
    [JsonIgnore]
    public FollowUpRuleStatus? Status { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
