using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A connect link just created, with the address that opens it.
/// </summary>
[Serializable]
public record CreatedConnectLink : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The link, as `channels.connectLinks.get` answers it.
    /// </summary>
    [JsonPropertyName("link")]
    public required ConnectLink Link { get; set; }

    /// <summary>
    /// The address to hand to the account's owner, shown this once: it holds the link's token, of which Peal keeps only a digest.
    /// </summary>
    [JsonPropertyName("url")]
    public required string Url { get; set; }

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
