using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record QueuePost
{
    /// <summary>
    /// The post's id, as `posts.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string PostId { get; set; }

    /// <summary>
    /// The ids of the channels a draft goes to, one at least. Left out, the draft's own channels or, when it has none, the queue's and its channel set's. A scheduled post keeps its channels.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string>? ChannelIds { get; set; }

    /// <summary>
    /// The id of the queue, as `automations.queues.list` answers it. Left out, the workspace's default queue.
    /// </summary>
    [JsonPropertyName("queueId")]
    public string? QueueId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
