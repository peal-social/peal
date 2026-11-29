using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record NewRecyclingRule
{
    /// <summary>
    /// How many posts it makes in all, the source counted: from 2 to 100. Left out, the rule ends on `until`, or after 100 posts.
    /// </summary>
    [JsonPropertyName("count")]
    public int? Count { get; set; }

    /// <summary>
    /// How long it waits from one post to the next.
    /// </summary>
    [JsonPropertyName("every")]
    public required RecyclingInterval Every { get; set; }

    /// <summary>
    /// The id of the post to repeat: scheduled, publishing or already out.
    /// </summary>
    [JsonPropertyName("postId")]
    public required string PostId { get; set; }

    /// <summary>
    /// The id of the queue it places its posts on, at its first free slot from each due time. Left out, each post goes out at its due time.
    /// </summary>
    [JsonPropertyName("queueId")]
    public string? QueueId { get; set; }

    /// <summary>
    /// The last day it makes a post on, as YYYY-MM-DD in the source's time zone.
    /// </summary>
    [JsonPropertyName("until")]
    public DateOnly? Until { get; set; }

    /// <summary>
    /// The texts the rule's posts take turns with, 10 at most: the source's text, then each variant in turn, then the source's again. Each is checked as the source saying it would be. None when left out.
    /// </summary>
    [JsonPropertyName("variants")]
    public IEnumerable<RecyclingVariant>? Variants { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
