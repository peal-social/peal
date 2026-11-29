using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record RecyclingRuleChange
{
    /// <summary>
    /// The recycling rule's id, as `automations.recycling.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string RuleId { get; set; }

    /// <summary>
    /// How many posts it makes in all, the source counted: from 2 to 100. Null takes the count away.
    /// </summary>
    [JsonPropertyName("count")]
    public int? Count { get; set; }

    /// <summary>
    /// True pauses the rule; false sets a paused rule going again.
    /// </summary>
    [JsonPropertyName("paused")]
    public bool? Paused { get; set; }

    /// <summary>
    /// The last day it makes a post on, as YYYY-MM-DD in the source's time zone. Null takes it away.
    /// </summary>
    [JsonPropertyName("until")]
    public DateOnly? Until { get; set; }

    /// <summary>
    /// The texts the rule's posts take turns with, 10 at most: the source's text, then each variant in turn, then the source's again. Each is checked as the source saying it would be. An empty array takes them away.
    /// </summary>
    [JsonPropertyName("variants")]
    public IEnumerable<RecyclingVariant>? Variants { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
