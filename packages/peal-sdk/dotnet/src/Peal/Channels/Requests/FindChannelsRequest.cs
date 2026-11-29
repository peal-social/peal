using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record FindChannelsRequest
{
    /// <summary>
    /// The page to read, as the page before named it in `nextCursor`, with the same filters. Left out, the first page.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many channels to answer, from 1 to 100. 50 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// Only the channels of this platform.
    /// </summary>
    [JsonIgnore]
    public Platform? Platform { get; set; }

    /// <summary>
    /// Only the channels whose handle, name on the platform or name in the workspace holds this text, whatever its case. 1 to 100 characters.
    /// </summary>
    [JsonIgnore]
    public string? Q { get; set; }

    /// <summary>
    /// Only the channels in this status.
    /// </summary>
    [JsonIgnore]
    public ChannelStatusName? Status { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
