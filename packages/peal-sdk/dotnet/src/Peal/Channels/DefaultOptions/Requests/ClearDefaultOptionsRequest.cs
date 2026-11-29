using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Channels;

[Serializable]
public record ClearDefaultOptionsRequest
{
    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ChannelId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
