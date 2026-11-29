using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ConnectOutcomeChoose : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The accounts the sign-in reached, to choose among.
    /// </summary>
    [JsonPropertyName("accounts")]
    public IEnumerable<ChoosableAccount> Accounts { get; set; } = new List<ChoosableAccount>();

    /// <summary>
    /// The way in the sign-in took, on platforms that have several: a new sign-in for another list of accounts starts with it. Null on other platforms.
    /// </summary>
    [JsonPropertyName("connection")]
    public ChannelConnection? Connection { get; set; }

    /// <summary>
    /// When the choice can no longer be made, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("expiresAt")]
    public required DateTime ExpiresAt { get; set; }

    /// <summary>
    /// Names this choice: send it back to `channels.chooseAccounts` with the accounts chosen.
    /// </summary>
    [JsonPropertyName("selection")]
    public required string Selection { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
