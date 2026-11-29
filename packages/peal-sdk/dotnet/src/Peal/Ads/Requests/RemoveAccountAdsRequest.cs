using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record RemoveAccountAdsRequest
{
    /// <summary>
    /// The ad account's id in Peal, as `listAccounts` answers it.
    /// </summary>
    [JsonIgnore]
    public required string AccountId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
