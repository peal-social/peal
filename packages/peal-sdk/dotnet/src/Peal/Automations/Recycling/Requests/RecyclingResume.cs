using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record RecyclingResume
{
    /// <summary>
    /// The recycling rule's id, as `automations.recycling.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string RuleId { get; set; }

    /// <summary>
    /// The texts the rule's posts take turns with, 10 at most: the source's text, then each variant in turn, then the source's again. Each is checked as the source saying it would be. Left out, the rule keeps its own.
    /// </summary>
    [JsonPropertyName("variants")]
    public IEnumerable<RecyclingVariant>? Variants { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
