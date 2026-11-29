using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record SetAnsweredReviewsRequest
{
    /// <summary>
    /// The id of the review, as a thread's `reviews` lists it.
    /// </summary>
    [JsonIgnore]
    public required string ReviewId { get; set; }

    /// <summary>
    /// `true` says the review needs no answer; `false` says it waits for one again.
    /// </summary>
    [JsonPropertyName("answered")]
    public required bool Answered { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
