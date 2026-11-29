using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record SlotsQueuesRequest
{
    /// <summary>
    /// The queue's id, as `automations.queues.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string QueueId { get; set; }

    /// <summary>
    /// How many slots to list, from 1 to 50. 10 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Count { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
