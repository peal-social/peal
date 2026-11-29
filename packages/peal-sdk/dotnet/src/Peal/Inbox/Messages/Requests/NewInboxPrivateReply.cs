using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record NewInboxPrivateReply
{
    /// <summary>
    /// Any text of your choosing, 1 to 255 characters, new for each private reply. Sent again within 24 hours with the same comment and text, it answers what the first request made and makes nothing more.
    /// </summary>
    [JsonIgnore]
    public string? IdempotencyKey { get; set; }

    /// <summary>
    /// The id of the comment whose author gets the message.
    /// </summary>
    [JsonPropertyName("commentId")]
    public required string CommentId { get; set; }

    /// <summary>
    /// The message, in plain text: 1 to 5000 characters without a NUL character, and no longer than the platform takes (1000 UTF-8 bytes on Instagram, 2000 characters on Messenger).
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
