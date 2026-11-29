using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A meter's terms, per billing account and calendar month (UTC).
/// </summary>
[Serializable]
public record MeterTerms : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The units included with a payment method.
    /// </summary>
    [JsonPropertyName("allowance")]
    public required int Allowance { get; set; }

    /// <summary>
    /// The units included without a payment method: past them, the meter pauses.
    /// </summary>
    [JsonPropertyName("allowanceWithout")]
    public required int AllowanceWithout { get; set; }

    /// <summary>
    /// What may be spent past the allowance unless the account changes it, in cents. Null where there is no ceiling.
    /// </summary>
    [JsonPropertyName("ceiling")]
    public int? Ceiling { get; set; }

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
