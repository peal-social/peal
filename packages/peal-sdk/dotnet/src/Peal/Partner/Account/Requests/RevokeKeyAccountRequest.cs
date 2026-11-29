using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Partner_;

[Serializable]
public record RevokeKeyAccountRequest
{
    /// <summary>
    /// The key's id, as `partner.account.listKeys` answers it.
    /// </summary>
    [JsonIgnore]
    public required string PartnerKeyId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
