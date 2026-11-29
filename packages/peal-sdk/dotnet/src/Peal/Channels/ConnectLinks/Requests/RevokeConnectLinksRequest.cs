using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Channels;

[Serializable]
public record RevokeConnectLinksRequest
{
    /// <summary>
    /// The connect link's id, as `channels.connectLinks.create` answers it.
    /// </summary>
    [JsonIgnore]
    public required string LinkId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
