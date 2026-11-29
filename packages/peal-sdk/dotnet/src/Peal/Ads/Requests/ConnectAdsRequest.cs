using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ConnectAdsRequest
{
    /// <summary>
    /// The ad network to sign in to.
    /// </summary>
    [JsonIgnore]
    public required AdNetwork Network { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
