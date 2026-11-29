using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Channels;

[Serializable]
public record NewChannelDefaults
{
    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The options to keep, of the channel's own platform. They may be unfinished, as a draft's may be.
    /// </summary>
    [JsonPropertyName("options")]
    public required TargetOptions Options { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
