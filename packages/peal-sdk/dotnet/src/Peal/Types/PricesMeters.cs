using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The price of each unit past a meter's allowance.
/// </summary>
[Serializable]
public record PricesMeters : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The price of the writing assistant's images past the allowance.
    /// </summary>
    [JsonPropertyName("assistantImages")]
    public required UnitPrice AssistantImages { get; set; }

    /// <summary>
    /// The price of the writing assistant's requests past the allowance.
    /// </summary>
    [JsonPropertyName("assistantRequests")]
    public required UnitPrice AssistantRequests { get; set; }

    /// <summary>
    /// The price of managed ads past the allowance.
    /// </summary>
    [JsonPropertyName("managedAds")]
    public required UnitPrice ManagedAds { get; set; }

    /// <summary>
    /// The price of inbox messages sent past the allowance.
    /// </summary>
    [JsonPropertyName("outboundMessages")]
    public required UnitPrice OutboundMessages { get; set; }

    /// <summary>
    /// The price of X's API calls past the allowance.
    /// </summary>
    [JsonPropertyName("xApi")]
    public required UnitPrice XApi { get; set; }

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
