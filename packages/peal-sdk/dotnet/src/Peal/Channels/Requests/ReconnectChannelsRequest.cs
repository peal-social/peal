using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ReconnectChannelsRequest
{
    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ChannelId { get; set; }

    /// <summary>
    /// `true` also asks the account for its direct messages, where the platform asks for them apart. `false` when left out.
    /// </summary>
    [JsonIgnore]
    public ReconnectChannelsRequestMessages? Messages { get; set; }

    /// <summary>
    /// `true` also asks to repost the account's own posts, where the platform asks for that apart (Bluesky). `false` when left out.
    /// </summary>
    [JsonIgnore]
    public ReconnectChannelsRequestReposts? Reposts { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
