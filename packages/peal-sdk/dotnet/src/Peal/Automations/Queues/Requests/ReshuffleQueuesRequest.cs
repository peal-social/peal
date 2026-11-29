using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record ReshuffleQueuesRequest
{
    /// <summary>
    /// The queue's id, as `automations.queues.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string QueueId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
