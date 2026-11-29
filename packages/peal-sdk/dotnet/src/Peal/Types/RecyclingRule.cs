using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A rule that makes a post repeat: a new post from a source post at an interval, until a count or a day, with text variants taken in turn.
/// </summary>
[Serializable]
public record RecyclingRule : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The source's time, in UTC (ISO 8601). Every due time counts from it, so moving the source does not move them.
    /// </summary>
    [JsonPropertyName("anchorAt")]
    public required DateTime AnchorAt { get; set; }

    /// <summary>
    /// The next 3 posts it will make at most, with the variant each says; empty once it ended.
    /// </summary>
    [JsonPropertyName("coming")]
    public IEnumerable<RecyclingComing> Coming { get; set; } = new List<RecyclingComing>();

    /// <summary>
    /// How many posts it makes in all, the source counted; null for no count. A rule makes 100 at most.
    /// </summary>
    [JsonPropertyName("count")]
    public int? Count { get; set; }

    /// <summary>
    /// When the rule was started, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// Why it ended; null unless it did.
    /// </summary>
    [JsonPropertyName("endedReason")]
    public RecyclingEndReason? EndedReason { get; set; }

    /// <summary>
    /// How long it waits from one post to the next.
    /// </summary>
    [JsonPropertyName("every")]
    public required RecyclingInterval Every { get; set; }

    /// <summary>
    /// The rule's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The time its latest post had, in UTC (ISO 8601). The next post is made once it has passed.
    /// </summary>
    [JsonPropertyName("lastDueAt")]
    public required DateTime LastDueAt { get; set; }

    /// <summary>
    /// How many posts it has made, the source counted.
    /// </summary>
    [JsonPropertyName("made")]
    public required int Made { get; set; }

    /// <summary>
    /// When its next post goes out, or from when it takes the queue's first free slot, in UTC (ISO 8601); null once it ended.
    /// </summary>
    [JsonPropertyName("nextDueAt")]
    public DateTime? NextDueAt { get; set; }

    /// <summary>
    /// The id of the queue it places its posts on; null when each goes out at its due time.
    /// </summary>
    [JsonPropertyName("queueId")]
    public string? QueueId { get; set; }

    /// <summary>
    /// The id of the post it repeats.
    /// </summary>
    [JsonPropertyName("sourcePostId")]
    public required string SourcePostId { get; set; }

    /// <summary>
    /// The id of the member who started it; null for an API key, or once they left Peal.
    /// </summary>
    [JsonPropertyName("startedBy")]
    public string? StartedBy { get; set; }

    /// <summary>
    /// How it was started: in the web app, with an API key or through an application. Its posts act as that, as it is when each is made.
    /// </summary>
    [JsonPropertyName("startedVia")]
    public required PostOrigin StartedVia { get; set; }

    /// <summary>
    /// Whether the rule makes posts, or why not.
    /// </summary>
    [JsonPropertyName("status")]
    public required RecyclingStatus Status { get; set; }

    /// <summary>
    /// The IANA time zone its wall-clock times are read in: the source's.
    /// </summary>
    [JsonPropertyName("timeZone")]
    public required string TimeZone { get; set; }

    /// <summary>
    /// The last day it makes a post on, in its time zone; null for none.
    /// </summary>
    [JsonPropertyName("until")]
    public DateOnly? Until { get; set; }

    /// <summary>
    /// The texts its posts take turns with: the source's text, then each variant in turn, then the source's again. Empty for none.
    /// </summary>
    [JsonPropertyName("variants")]
    public IEnumerable<RecyclingRuleVariantsItem> Variants { get; set; } =
        new List<RecyclingRuleVariantsItem>();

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
