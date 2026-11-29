using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record WithdrawReplyReviewsRequest
{
    /// <summary>
    /// The id of the review, as a thread's `reviews` lists it.
    /// </summary>
    [JsonIgnore]
    public required string ReviewId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
