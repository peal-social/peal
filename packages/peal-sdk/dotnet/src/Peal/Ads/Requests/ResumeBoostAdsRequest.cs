using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ResumeBoostAdsRequest
{
    /// <summary>
    /// The boost's id, as `listBoosts` answers it.
    /// </summary>
    [JsonIgnore]
    public required string BoostId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
