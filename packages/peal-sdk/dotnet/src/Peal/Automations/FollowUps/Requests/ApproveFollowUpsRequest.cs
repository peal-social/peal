using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record ApproveFollowUpsRequest
{
    /// <summary>
    /// The follow-up rule's id, as `automations.followUps.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string RuleId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
