using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A unit price: `cents` for every `per` units.
/// </summary>
[Serializable]
public record UnitPrice : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The price, in cents excluding tax.
    /// </summary>
    [JsonPropertyName("cents")]
    public required int Cents { get; set; }

    /// <summary>
    /// How many units the price is for.
    /// </summary>
    [JsonPropertyName("per")]
    public required int Per { get; set; }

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
