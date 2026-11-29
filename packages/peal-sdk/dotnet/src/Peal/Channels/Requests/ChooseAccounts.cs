using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ChooseAccounts
{
    /// <summary>
    /// The platform of the account, one of `platforms` in `channels.platforms`.
    /// </summary>
    [JsonIgnore]
    public required Platform Platform { get; set; }

    /// <summary>
    /// The `accountId` of each account to connect, from 1 to 100 of those the sign-in listed.
    /// </summary>
    [JsonPropertyName("accountIds")]
    public IEnumerable<string> AccountIds { get; set; } = new List<string>();

    /// <summary>
    /// The `selection` the completed sign-in answered.
    /// </summary>
    [JsonPropertyName("selection")]
    public required string Selection { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
