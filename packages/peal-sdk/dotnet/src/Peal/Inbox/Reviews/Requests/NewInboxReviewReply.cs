using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record NewInboxReviewReply
{
    /// <summary>
    /// The id of the review, as a thread's `reviews` lists it.
    /// </summary>
    [JsonIgnore]
    public required string ReviewId { get; set; }

    /// <summary>
    /// Any text of your choosing, 1 to 255 characters, new for each reply. Sent again within 24 hours with the same review and text, it answers the reply the first request made and sends no other.
    /// </summary>
    [JsonIgnore]
    public string? IdempotencyKey { get; set; }

    /// <summary>
    /// The reply, in plain text: 1 to 4096 characters without a NUL character, and 4096 UTF-8 bytes at most, as Google counts.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
