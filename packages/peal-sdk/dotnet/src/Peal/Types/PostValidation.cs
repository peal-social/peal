using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What sending a post would come to, with nothing made: `valid`, and everything that would refuse it, all at once.
/// </summary>
[Serializable]
public record PostValidation : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the post, sent as it is, would wait for an approval, as the workspace asks of this caller: it would be made with the status `awaitingApproval`, and go out only once approved. False when the request gave no time.
    /// </summary>
    [JsonPropertyName("awaitsApproval")]
    public required bool AwaitsApproval { get; set; }

    /// <summary>
    /// One preview per channel of the workspace the post names, in the order given.
    /// </summary>
    [JsonPropertyName("channels")]
    public IEnumerable<ChannelPreview> Channels { get; set; } = new List<ChannelPreview>();

    /// <summary>
    /// The channels that already have the same content from another post near its time, which `posts.create` refuses unless told `allowDuplicate`. Empty when the request gave no time, or allowed them.
    /// </summary>
    [JsonPropertyName("duplicates")]
    public IEnumerable<DuplicateOnChannel> Duplicates { get; set; } =
        new List<DuplicateOnChannel>();

    /// <summary>
    /// The limit of the plan the post would pass. Null when the plan has room, on a server that does not bill, or when the request gave no time.
    /// </summary>
    [JsonPropertyName("planLimit")]
    public PlanShortfall? PlanLimit { get; set; }

    /// <summary>
    /// Why the queue the request adds it to has no slot for it. Left out when it has one, or the request adds it to no queue.
    /// </summary>
    [JsonPropertyName("queueNoRoom")]
    public QueueNoRoom? QueueNoRoom { get; set; }

    /// <summary>
    /// The slot of the queue it would take if sent now, in UTC (ISO 8601), at which everything else was checked. Left out when the request adds it to no queue, or the queue has no free slot.
    /// </summary>
    [JsonPropertyName("queueSlot")]
    public DateTime? QueueSlot { get; set; }

    /// <summary>
    /// Whether its time can be kept. Null when the request gave no time.
    /// </summary>
    [JsonPropertyName("schedule")]
    public ScheduleCheck? Schedule { get; set; }

    /// <summary>
    /// The ids of the channels it names that are not the workspace's.
    /// </summary>
    [JsonPropertyName("unknownChannels")]
    public IEnumerable<string> UnknownChannels { get; set; } = new List<string>();

    /// <summary>
    /// The ids of the media it shows that are not the workspace's, or not ready.
    /// </summary>
    [JsonPropertyName("unknownMedia")]
    public IEnumerable<string> UnknownMedia { get; set; } = new List<string>();

    /// <summary>
    /// True when nothing in this answer refuses the post. It can still be refused later, if a channel is disconnected or the plan's month fills meanwhile.
    /// </summary>
    [JsonPropertyName("valid")]
    public required bool Valid { get; set; }

    /// <summary>
    /// What is wrong with the post whatever the channel: no channel at all, or a text or options for a channel it does not go to.
    /// </summary>
    [JsonPropertyName("violations")]
    public IEnumerable<ContentViolation> Violations { get; set; } = new List<ContentViolation>();

    /// <summary>
    /// What the post would be made without or meet, such as channels of the sets it names that are no longer connected. Left out when there is nothing to say.
    /// </summary>
    [JsonPropertyName("warnings")]
    public IEnumerable<PostWarning>? Warnings { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
