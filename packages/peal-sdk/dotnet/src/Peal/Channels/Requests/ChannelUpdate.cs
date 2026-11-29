using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ChannelUpdate
{
    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The name the workspace calls the channel by: 60 characters at most, on one line, with no spaces at either end. Null takes the name away.
    /// </summary>
    [JsonPropertyName("label")]
    public string? Label { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
