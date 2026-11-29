using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A band of the account ladder: the accounts up to `upTo`, each at `monthly`.
/// </summary>
[Serializable]
public record AccountBand : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What each account of the band costs a month, in cents excluding tax.
    /// </summary>
    [JsonPropertyName("monthly")]
    public required int Monthly { get; set; }

    /// <summary>
    /// The last account the band holds, counted from a billing account's first. Null for no end.
    /// </summary>
    [JsonPropertyName("upTo")]
    public int? UpTo { get; set; }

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
