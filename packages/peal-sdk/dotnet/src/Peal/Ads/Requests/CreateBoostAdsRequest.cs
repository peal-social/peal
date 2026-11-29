using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record CreateBoostAdsRequest
{
    /// <summary>
    /// A key of 1 to 255 characters you choose for this boost. The same key with the same request answers the boost it made, and never makes another.
    /// </summary>
    [JsonIgnore]
    public required string IdempotencyKey { get; set; }

    [JsonIgnore]
    public required NewBoost Body { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
