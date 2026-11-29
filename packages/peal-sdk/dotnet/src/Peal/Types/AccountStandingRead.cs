using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record AccountStandingRead : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Why the account cannot post now. Null when it can.
    /// </summary>
    [JsonPropertyName("blocked")]
    public TikTokBlock? Blocked { get; set; }

    /// <summary>
    /// What the account narrows in its platform's rules.
    /// </summary>
    [JsonPropertyName("restrictions")]
    public IEnumerable<AccountRestriction> Restrictions { get; set; } =
        new List<AccountRestriction>();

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
