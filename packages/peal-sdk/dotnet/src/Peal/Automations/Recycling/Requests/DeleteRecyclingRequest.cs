using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record DeleteRecyclingRequest
{
    /// <summary>
    /// The recycling rule's id, as `automations.recycling.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string RuleId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
