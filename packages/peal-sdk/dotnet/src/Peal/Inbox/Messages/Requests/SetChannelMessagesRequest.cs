using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record SetChannelMessagesRequest
{
    /// <summary>
    /// The id of the channel.
    /// </summary>
    [JsonIgnore]
    public required string ChannelId { get; set; }

    /// <summary>
    /// `true` turns the channel's direct messages on; `false` turns them off and deletes the conversations Peal kept of the channel.
    /// </summary>
    [JsonPropertyName("enabled")]
    public required bool Enabled { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
